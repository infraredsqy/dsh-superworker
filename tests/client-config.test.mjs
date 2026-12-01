/* Layout table for the config section: locks in how rows grow out of readings, how known keys are
 * described, which category each row falls under, and how the page's sections come out.
 *
 * The tool is the single source of truth for config keys; this side never declares "which keys the
 * tool has": rows grow out of `config list` readings, registered keys render per the table, and
 * unregistered ones fall back to raw key name + text input. The dropdown candidates are the
 * engine's own declaration, handed in with the reading — this side spells no candidate word of its
 * own. No UI snapshots are locked; instead a few things that could silently drift are: a key
 * present in the reading losing its row, a dropdown settling on its first option when the reading
 * has no value, an out-of-list candidate value being silently snapped back to the first option,
 * and a second candidate list growing back on this side.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CONFIG_GROUPS,
  configRowsOf,
  configSectionsOf,
  GROUP_WORDS,
  groupOfUnregistered,
  KNOWN_CONFIG_ROWS,
  LAYER_WORDS,
  lineRowsOf,
  pickState,
  routeGroupsOf,
  routeState,
  rowWords,
} from '../src/client/config-rows.ts'
import { createLocalePort } from '../src/client/locale.ts'

/** The zh translator the panel itself stands on before any language service attaches: the words a reader actually sees. */
const t = createLocalePort().getSnapshot().t

/** A synthetic reading: key names are arbitrary — the rendering only cares "one row per printed key". */
function entry(value, layer = 'project', options) {
  return options === undefined ? { value, layer } : { value, layer, options }
}

test('every registered key is described: name, caption, group, none missing', () => {
  for (const row of Object.values(KNOWN_CONFIG_ROWS)) {
    const words = rowWords(t, row)
    assert.ok(words.name.length > 0 && words.caption.length > 0, `${row.key} has no name or no caption`)
    assert.ok(CONFIG_GROUPS.includes(row.group), `${row.key} falls outside the three groups`)
  }
})

test('rows grow out of the reading: only keys the reading has get a row; known keys follow the table order, not the tool\'s print order', () => {
  /* The reading is deliberately given in the tool's print order: the rendered order is still the table's own. */
  const rows = configRowsOf({
    max_agents: entry('1'),
    test_tier: entry('full'),
    worktree_mode: entry('off'),
    issue_repair: entry('on', 'default'),
  })

  assert.deepEqual(rows.map((row) => row.key), ['worktree_mode', 'test_tier', 'max_agents', 'issue_repair'])
  /* If the tool ever stops printing a key, its row disappears with it — nothing is drawn for what doesn't exist; this repo does not backfill rows. */
  assert.deepEqual(configRowsOf({ max_agents: entry('1') }).map((row) => row.key), ['max_agents'])
})

test('unregistered keys: raw key name + text input, after the known rows, none dropped', () => {
  const rows = configRowsOf({
    max_agents: entry('1'),
    spawner: entry('dsh'),
    test_tier: entry('full'),
    worktree_mode: entry('off'),
    issue_repair: entry('on', 'default'),
  })

  assert.deepEqual(rows.map((row) => row.key), ['worktree_mode', 'test_tier', 'max_agents', 'issue_repair', 'spawner'])
  const stranger = rows[4]
  assert.equal(stranger.name, null, 'an unregistered key has no name to look up, the table leaves it empty')
  assert.equal(rowWords(t, stranger).name, 'spawner', 'an unregistered key shows its raw name, no invented name')
  assert.equal(stranger.kind, 'text', 'an unregistered key gets a text input, no guessed control shape')
  assert.equal(stranger.options, undefined)
  assert.ok(rowWords(t, stranger).caption.length > 0, 'an unregistered key still has a caption saying who judges the value')
})

test('registered keys render per the table: the table\'s description stands whatever control the reading grows', () => {
  /* With candidates in the reading, the drawn row is the table's own, carrying the reading's words. */
  const options = ['off', 'fork']
  const described = configRowsOf({ worktree_mode: entry('fork', 'project', options) })
  assert.deepEqual(described[0], { ...KNOWN_CONFIG_ROWS['worktree_mode'], options })
  /* Without them the row falls back to a text box, but stays the table's: name, caption and group
   * keep standing, so a described key never degrades into a raw unregistered row. */
  const fallback = configRowsOf({ worktree_mode: entry('off') })[0]
  assert.equal(fallback.kind, 'text')
  assert.equal(fallback.name, KNOWN_CONFIG_ROWS['worktree_mode'].name)
  assert.equal(fallback.caption, KNOWN_CONFIG_ROWS['worktree_mode'].caption)
  assert.equal(fallback.group, KNOWN_CONFIG_ROWS['worktree_mode'].group)
})

test('a knob the declaration lets both wide layers carry is an ordinary described row: the project pane writes its own layer', () => {
  /* `answer` declares layers: ['project', 'global'] — the machine layer is the person's default, the
   * project layer the override. The pane's write road lands on the project layer, so the row is an
   * ordinary described row with a live control, not the read-only dead end it once was. */
  const options = ['technical', 'plain']
  const rows = configRowsOf({ answer: entry('plain', 'default', options) })
  assert.deepEqual(rows.map((row) => row.key), ['answer'])
  const row = rows[0]
  assert.deepEqual(row, { ...KNOWN_CONFIG_ROWS['answer'], options }, 'the knob is described by the table, carrying the reading\'s candidates')
  assert.equal(row.kind, 'pick', 'a live control: the pane writes the project layer, the engine judges')
  assert.deepEqual(row.options, options, 'the candidates are the declaration\'s, riding on the reading')
  assert.ok(rowWords(t, row).name.length > 0, 'the row has its own name in the reader\'s language')
  assert.ok(rowWords(t, row).caption.length > 0, 'the caption says what the knob decides')
})

test('the line category\'s rows grow out of a line reading: the engine\'s own first, then the plugin knobs a line may carry', () => {
  const lineEntry = (value, layer = 'cycle', extra) => ({ value, layer, ...extra })
  const rows = lineRowsOf({
    when_shelved: lineEntry('continue', 'cycle', { options: ['stop', 'continue'], layers: ['cycle'] }),
    parallel: lineEntry('2', 'cycle', { layers: ['cycle', 'project', 'global'] }),
    model: lineEntry('-', 'default', { layers: ['cycle', 'project'] }),
    issue_pool: lineEntry('on', 'project', { layers: ['node', 'cycle', 'project', 'global'] }),
    issue_pool_weight_limit: lineEntry('20', 'project', { layers: ['node', 'cycle', 'project', 'global'] }),
    test_audit: lineEntry('on', 'default', { layers: ['node', 'cycle', 'project', 'global'] }),
    test_seconds_limit: lineEntry('-', 'default', { layers: ['node', 'cycle', 'project', 'global'] }),
    max_agents: lineEntry('3', 'default', { layers: ['project', 'global'] }),
    answer: lineEntry('plain', 'default', { options: ['technical', 'plain'], layers: ['project', 'global'] }),
  })

  /* The engine's own in their own order, then the plugin knobs the declaration lets a line carry;
   * the wide-only knobs (max_agents, answer) are not line settings and get no row. */
  assert.deepEqual(rows.map((row) => row.key), [
    'when_shelved', 'parallel', 'model',
    'issue_pool', 'issue_pool_weight_limit', 'test_audit', 'test_seconds_limit',
  ])
  const whenShelved = rows[0]
  assert.equal(whenShelved.kind, 'pick', 'when_shelved is a pick; its candidates are the reading\'s')
  assert.deepEqual(whenShelved.options, ['stop', 'continue'])
  assert.equal(rows[2].kind, 'model', 'the route row is its own control: its candidates are the host\'s live registry, not a vocabulary')
  assert.ok(rowWords(t, whenShelved).caption.includes('管线'), 'the line rows speak the line-flavored captions')
  const poolOnLine = rows.find((row) => row.key === 'issue_pool')
  assert.equal(poolOnLine.name, KNOWN_CONFIG_ROWS['issue_pool'].name, 'a plugin knob keeps the name the project rows use — the same knob, one name')
  assert.notEqual(poolOnLine.caption, KNOWN_CONFIG_ROWS['issue_pool'].caption, 'its caption under the picker is the line-flavored one')
  const stranger = rows.find((row) => row.key === 'spawner')
  assert.equal(stranger, undefined, 'a key the declaration does not let a line carry gets no row here')
})

test('an unregistered key the declaration lets a line carry falls back to a text row in the line category', () => {
  const rows = lineRowsOf({
    spawner: { value: 'dsh', layer: 'cycle', layers: ['node', 'cycle', 'project', 'global'] },
  })
  assert.deepEqual(rows.map((row) => row.key), ['spawner'])
  assert.equal(rows[0].kind, 'text')
  assert.equal(rows[0].group, 'line')
  assert.equal(rowWords(t, rows[0]).name, 'spawner')
})

test('the line layer reads as the category\'s own word, and the groups carry it in the index', () => {
  assert.ok(CONFIG_GROUPS.includes('line'), 'the line category is one of the index groups')
  assert.deepEqual(LAYER_WORDS.cycle, 'config.layer.cycle')
})

/* ── The route row: the host's live catalogue, not a declaration ────────────────────────────── */

test('the route row is its own kind on both layers: the project page and the line page offer the same picker', () => {
  assert.equal(KNOWN_CONFIG_ROWS['model'].kind, 'model', 'the project row is the route control')
  assert.equal(KNOWN_CONFIG_ROWS['model'].group, 'general')
  const lineRows = lineRowsOf({
    model: { value: '-', layer: 'default', layers: ['cycle', 'project'] },
  })
  assert.deepEqual(lineRows.map((row) => row.key), ['model'])
  assert.equal(lineRows[0].kind, 'model', 'the line row is the same control under the picker')
  /* The two layers of one knob read differently on purpose: the project row says what the repository
   * inherits, the line row says what this one line overrides. One word for both would leave the reader
   * unable to tell which scope they are editing. */
  assert.notEqual(lineRows[0].name, KNOWN_CONFIG_ROWS['model'].name, 'the line row names its own scope')
  assert.notEqual(lineRows[0].caption, KNOWN_CONFIG_ROWS['model'].caption, 'and says what it overrides')
  assert.ok(rowWords(t, lineRows[0]).caption.length > 0, 'the line row still has words to read')
})

test('routes fold into one group per provider, in the host\'s own order, and a repeated provider appends', () => {
  const routes = [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
    { provider: 'google', model: 'flash', name: 'Flash-Lite', providerName: 'Google' },
    { provider: 'zai', model: 'glm-4', name: 'GLM-4', providerName: 'Z.ai' },
  ]
  assert.deepEqual(routeGroupsOf(routes), [
    { provider: 'zai', name: 'Z.ai', models: [{ value: 'zai/glm-5.4', name: 'GLM-5.4' }, { value: 'zai/glm-4', name: 'GLM-4' }] },
    { provider: 'google', name: 'Google', models: [{ value: 'google/flash', name: 'Flash-Lite' }] },
  ], 'the group is the provider, the value is the route, and the label is the name')
  assert.deepEqual(routeGroupsOf([]), [], 'a host with no registry offers no groups, and invents none')
})

test('a route reading: unstated is the empty choice, an advertised route selects itself, an unadvertised one keeps its own option', () => {
  const routes = [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
  ]
  /* The tool prints an unstated reading as its dash, and a free-word cell can also hold the empty word:
   * both mean nobody on this layer said anything, which is what the empty choice stands for. */
  assert.deepEqual(routeState({ value: '-', layer: 'default' }, routes), { value: '', unset: true, extra: null })
  assert.deepEqual(routeState({ value: '', layer: 'default' }, routes), { value: '', unset: true, extra: null })
  assert.deepEqual(routeState(undefined, routes), { value: '', unset: true, extra: null })
  assert.deepEqual(
    routeState({ value: 'zai/glm-5.4', layer: 'cycle' }, routes),
    { value: 'zai/glm-5.4', unset: false, extra: null },
    'an advertised route selects itself',
  )
  /* The record is the truth: a route this host stopped advertising is exactly the one the reader needs
   * to see in order to change it, so it becomes an option of its own rather than snapping away. */
  assert.deepEqual(
    routeState({ value: 'open-design/some-model', layer: 'project' }, routes),
    { value: 'open-design/some-model', unset: false, extra: 'open-design/some-model' },
  )
})

test('the table spells no candidates: the engine\'s declaration is the only vocabulary, the reading is where it arrives', () => {
  /* A candidate word spelled here would be a second copy of the engine's list, drifting the moment
   * the engine edits its declaration — the very debt this face once carried. */
  for (const row of Object.values(KNOWN_CONFIG_ROWS)) {
    assert.equal(row.options, undefined, `${row.key} hand-copies candidates; candidates grow from the reading only`)
  }
})

test('candidates are the reading\'s own words: a vocabulary this client has never spelled is offered as it stands (the engine edits its declaration, the client changes nothing)', () => {
  /* The words below are spelled nowhere in this client — the engine's declaration is their only
   * home. The row's options are the entry's options, whatever they are; nothing here pins which
   * words the engine states. */
  const options = ['alpha', 'beta', 'gamma']
  const rows = configRowsOf({ worktree_mode: entry('beta', 'project', options) })
  assert.deepEqual(rows[0].options, options, 'the row offers exactly the reading\'s words, in the reading\'s order')
  assert.deepEqual(
    pickState({ value: 'gamma', layer: 'project' }, rows[0].options),
    { value: 'gamma', extra: null },
    'a declared word draws as its own option',
  )
})

test('a key the engine declares no vocabulary for falls back to a text box, even when the table calls it a dropdown; only the dropdown kind reads the candidates', () => {
  const rows = configRowsOf({
    worktree_mode: entry('off'),
    max_agents: entry('1', 'project', ['1', '2']),
    spawner: entry('dsh', 'project', ['dsh', 'other']),
  })
  const fallback = rows.find((row) => row.key === 'worktree_mode')
  assert.equal(fallback.kind, 'text', 'no declared vocabulary, no dropdown — a control with no words in it is not drawn')
  assert.equal(fallback.options, undefined, 'the fallback invents no candidates')
  assert.equal(rows.find((row) => row.key === 'max_agents').kind, 'num', 'a number row stays a number row')
  assert.equal(rows.find((row) => row.key === 'max_agents').options, undefined, 'a non-dropdown row ignores the candidates')
  assert.equal(rows.find((row) => row.key === 'spawner').kind, 'text', 'an unregistered key stays a text box')
  assert.equal(rows.find((row) => row.key === 'spawner').options, undefined, 'an unregistered row takes no candidates either')
})

test('when the reading has no value for the key, neither dropdown settles on an option (left empty), not the first one', () => {
  const readings = configRowsOf({
    worktree_mode: entry('off', 'project', ['off', 'fork', 'reuse']),
    test_tier: entry('full', 'project', ['full', 'minimal']),
  })
  const picks = readings.filter((row) => row.kind === 'pick')
  assert.deepEqual(picks.map((row) => row.key), ['worktree_mode', 'test_tier'])
  for (const row of picks) {
    const options = row.options
    assert.deepEqual(pickState(undefined, options), { value: '', extra: null }, `${row.key} settled on an option with no value`)
    /* Leaving empty is not done by stuffing an empty word into the candidates: the list keeps only the words the declaration states. */
    assert.ok(!options.includes(''), `${row.key} had an empty word stuffed into its candidates`)
  }
})

test('a value in the reading: show it among the options, add it as its own option if not among them, never fall back to the first option', () => {
  for (const row of configRowsOf({
    worktree_mode: entry('fork', 'project', ['off', 'fork', 'reuse']),
    test_tier: entry('minimal', 'project', ['full', 'minimal']),
  }).filter((one) => one.kind === 'pick')) {
    const options = row.options
    assert.deepEqual(pickState({ value: options[1], layer: 'project' }, options), { value: options[1], extra: null })
    assert.deepEqual(pickState({ value: 'partial', layer: 'project' }, options), { value: 'partial', extra: 'partial' })
  }
})

test('sections split from rows: 常规 / 问题 / 测试; table order within a section; an empty group loses both its section and its index entry', () => {
  const sections = configSectionsOf({
    max_agents: entry('1'),
    test_seconds_limit: entry('-', 'default'),
    worktree_mode: entry('off'),
    issue_pool: entry('on', 'default'),
    test_tier: entry('full'),
    issue_pool_weight_limit: entry('-', 'default'),
    test_audit: entry('on', 'default'),
  })

  assert.deepEqual(sections.map((section) => section.group), ['general', 'issue', 'test'])
  assert.deepEqual(sections.map((section) => section.rows.map((row) => row.key)), [
    ['worktree_mode', 'test_tier', 'max_agents'],
    ['issue_pool', 'issue_pool_weight_limit'],
    ['test_audit', 'test_seconds_limit'],
  ])
  /* Only keys the reading printed: a group whose keys are all absent is dropped, not drawn empty. */
  assert.deepEqual(
    configSectionsOf({ max_agents: entry('1') }).map((section) => [section.group, section.rows.length]),
    [['general', 1]],
  )
  assert.deepEqual(configSectionsOf({}), [])
})

test('unregistered keys group by prefix: issue_ into issue, test_ into test, the rest into general', () => {
  assert.equal(groupOfUnregistered('issue_pool'), 'issue')
  assert.equal(groupOfUnregistered('test_audit'), 'test')
  assert.equal(groupOfUnregistered('spawner'), 'general')
  assert.equal(groupOfUnregistered('max_workers'), 'general')

  assert.deepEqual(
    configSectionsOf({
      test_shard: entry('4', 'default'),
      spawner: entry('dsh'),
      issue_scan: entry('on', 'default'),
    }).map((section) => [section.group, section.rows.map((row) => row.key)]),
    [
      ['general', ['spawner']],
      ['issue', ['issue_scan']],
      ['test', ['test_shard']],
    ],
  )
})

/* ── The acceptance-review section: exactly two controls, in both languages ─────────────────── */

import { en as enWords } from '../src/client/locales/en.ts'
import { zh as zhWords } from '../src/client/locales/zh.ts'

test('the review section is exactly two controls: the switch and the round cap, both described', () => {
  assert.equal(KNOWN_CONFIG_ROWS['review_auto'].kind, 'toggle', 'the acceptance switch draws as on / off')
  assert.equal(KNOWN_CONFIG_ROWS['review_auto'].group, 'review')
  assert.equal(KNOWN_CONFIG_ROWS['max_review_rounds'].kind, 'num', 'the round cap draws as a number')
  assert.equal(KNOWN_CONFIG_ROWS['max_review_rounds'].group, 'review')
  for (const key of ['review_auto', 'max_review_rounds']) {
    const words = rowWords(t, KNOWN_CONFIG_ROWS[key])
    assert.ok(words.name.length > 0 && words.caption.length > 0, `${key} has its own name and caption`)
  }
})

test('the review keys form their own section, between tests and pipelines, with no other keys in it', () => {
  const sections = configSectionsOf({
    worktree_mode: entry('off'),
    review_auto: entry('on', 'default'),
    test_tier: entry('full'),
    max_review_rounds: entry('-', 'default'),
  })
  assert.deepEqual(sections.map((section) => section.group), ['general', 'review'])
  assert.deepEqual(sections.map((section) => section.rows.map((row) => row.key)), [
    ['worktree_mode', 'test_tier'],
    ['review_auto', 'max_review_rounds'],
  ])
  assert.equal(t(GROUP_WORDS[sections[1].group]), '验收')
})

test('the review knobs carry on the line layer, with the line-flavored captions and one name', () => {
  const rows = lineRowsOf({
    review_auto: { value: 'on', layer: 'cycle', layers: ['node', 'cycle', 'project', 'global'] },
    max_review_rounds: { value: '-', layer: 'default', layers: ['node', 'cycle', 'project', 'global'] },
  })
  assert.deepEqual(rows.map((row) => row.key), ['review_auto', 'max_review_rounds'])
  const switchRow = rows[0]
  assert.equal(switchRow.name, KNOWN_CONFIG_ROWS['review_auto'].name, 'the same knob, one name')
  assert.notEqual(switchRow.caption, KNOWN_CONFIG_ROWS['review_auto'].caption, 'its caption under the picker is the line-flavored one')
  assert.ok(rowWords(t, switchRow).caption.includes('该管线'), 'the line caption speaks the line layer')
  assert.equal(rows[1].kind, 'num')
})

test('an unregistered review-plugin key falls into the review section by its prefix', () => {
  assert.equal(groupOfUnregistered('review_x'), 'review')
  assert.equal(groupOfUnregistered('max_review_extra'), 'review')
})

test('both languages describe the acceptance-review section with the same keys', () => {
  const keys = [
    'config.group.review',
    'config.row.review_auto.name',
    'config.row.review_auto.caption',
    'config.row.max_review_rounds.name',
    'config.row.max_review_rounds.caption',
    'config.line.row.review_auto.caption',
    'config.line.row.max_review_rounds.caption',
  ]
  for (const key of keys) {
    assert.ok(typeof zhWords[key] === 'string' && zhWords[key].length > 0, `zh misses ${key}`)
    assert.ok(typeof enWords[key] === 'string' && enWords[key].length > 0, `en misses ${key}`)
  }
})

/* ── The file-split section: exactly two controls, in both languages ────────────────────────── */

test('the split section is exactly two controls: the switch and the line threshold, both described', () => {
  assert.equal(KNOWN_CONFIG_ROWS['file_split'].kind, 'toggle', 'the large-file switch draws as on / off')
  assert.equal(KNOWN_CONFIG_ROWS['file_split'].group, 'split')
  assert.equal(KNOWN_CONFIG_ROWS['split_line_threshold'].kind, 'num', 'the line threshold draws as a number')
  assert.equal(KNOWN_CONFIG_ROWS['split_line_threshold'].group, 'split')
  for (const key of ['file_split', 'split_line_threshold']) {
    const words = rowWords(t, KNOWN_CONFIG_ROWS[key])
    assert.ok(words.name.length > 0 && words.caption.length > 0, `${key} has its own name and caption`)
  }
})

test('the split keys form their own section, after review and before the pipelines, with no other keys in it', () => {
  const sections = configSectionsOf({
    worktree_mode: entry('off'),
    review_auto: entry('on', 'default'),
    file_split: entry('on', 'default'),
    split_line_threshold: entry('-', 'default'),
  })
  assert.deepEqual(sections.map((section) => section.group), ['general', 'review', 'split'])
  assert.deepEqual(sections.map((section) => section.rows.map((row) => row.key)), [
    ['worktree_mode'],
    ['review_auto'],
    ['file_split', 'split_line_threshold'],
  ])
  assert.equal(t(GROUP_WORDS[sections[2].group]), '拆分')
})

test('the split knobs carry on the line layer, with the line-flavored captions and one name', () => {
  const rows = lineRowsOf({
    file_split: { value: 'on', layer: 'cycle', layers: ['node', 'cycle', 'project', 'global'] },
    split_line_threshold: { value: '-', layer: 'default', layers: ['node', 'cycle', 'project', 'global'] },
  })
  assert.deepEqual(rows.map((row) => row.key), ['file_split', 'split_line_threshold'])
  const switchRow = rows[0]
  assert.equal(switchRow.name, KNOWN_CONFIG_ROWS['file_split'].name, 'the same knob, one name')
  assert.notEqual(switchRow.caption, KNOWN_CONFIG_ROWS['file_split'].caption, 'its caption under the picker is the line-flavored one')
  assert.ok(rowWords(t, switchRow).caption.includes('该管线'), 'the line caption speaks the line layer')
  assert.equal(rows[1].kind, 'num')
})

test('an unregistered split-plugin key falls into the split section by its prefix', () => {
  assert.equal(groupOfUnregistered('split_extra'), 'split')
})

test('both languages describe the file-split section with the same keys', () => {
  const keys = [
    'config.group.split',
    'config.row.file_split.name',
    'config.row.file_split.caption',
    'config.row.split_line_threshold.name',
    'config.row.split_line_threshold.caption',
    'config.line.row.file_split.caption',
    'config.line.row.split_line_threshold.caption',
  ]
  for (const key of keys) {
    assert.ok(typeof zhWords[key] === 'string' && zhWords[key].length > 0, `zh misses ${key}`)
    assert.ok(typeof enWords[key] === 'string' && enWords[key].length > 0, `en misses ${key}`)
  }
})