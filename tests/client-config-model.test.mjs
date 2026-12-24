/* The model + thinking-effort reading arithmetic: how a layer's `model` cell reads as one host's
 * bound selection (model and effort together, the legacy bare route and the engine dash included),
 * how a pick writes that host's entry alone (the bound entry for a stated level, the bare route
 * for the model's own default), and how the host's flat route list folds for the picker — split
 * level ids of one base model collapse into a single entry carrying their levels, a lone suffix
 * id with no bare base beside it and no sibling stays plain, and the level list a model offers
 * (its folded variants, or the registry's own efforts) names the option in force and the entry
 * value each pick lands. No case locks a snapshot: every answer is judged as the invariant it
 * exists to keep.
 *
 *   node --test tests/client-config-model.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultRouteOfFolded,
  effortReadingOf,
  effortVariantOf,
  findPickerModel,
  localizedEffortWord,
  MODEL_EFFORT_SUFFIXES,
  pickerGroupsOf,
  routeMapOf,
  routeMatches,
  routeStatedOn,
  selectionMapOf,
  selectionOfHost,
  sourceOfHost,
  sourcesOf,
  withRouteOfHost,
  withSelectionOfHost,
} from '../src/client/shared/config-rows.ts'
import { createLocalePort } from '../src/client/seams/locale.ts'

const t = createLocalePort().getSnapshot().t

/** A route in the host's own catalogue shape. */
const route = (provider, model, name = model, extra = {}) => ({ provider, model, name, providerName: provider, ...extra })

/* ── The bound selection: reading and writing one host's entry ─────────────────────────────── */

test('a layer reads as bound selections: bare routes, bound entries, and the dash are each what they are', () => {
  const bound = { dsh: { model: 'zai/glm-5.4', effort: 'high' }, antigravity: 'hydrogen' }
  assert.deepEqual(selectionMapOf({ value: bound, layer: 'project' }), {
    dsh: { model: 'zai/glm-5.4', effort: 'high' },
    antigravity: { model: 'hydrogen' },
  })
  /* The legacy one-word shape resolves for the driving host alone, and the engine dash is not a route. */
  assert.deepEqual(selectionMapOf({ value: 'zai/glm-5.4', layer: 'cycle' }, 'dsh'), { dsh: { model: 'zai/glm-5.4' } })
  assert.deepEqual(selectionMapOf({ value: '-', layer: 'project' }, 'dsh'), {})
  assert.deepEqual(selectionMapOf({ value: null, layer: 'builtin' }), {})
  assert.deepEqual(selectionMapOf(undefined), {})
  /* An entry whose effort is blank is the model without a level, never an empty-word level. */
  assert.deepEqual(selectionMapOf({ value: { dsh: { model: 'a/b', effort: '' } } }), { dsh: { model: 'a/b' } })
  assert.deepEqual(selectionOfHost({ value: bound, layer: 'project' }, 'dsh'), { model: 'zai/glm-5.4', effort: 'high' })
  assert.equal(selectionOfHost({ value: bound, layer: 'project' }, 'zcode'), null)
})

test('the bare-route map reads the model half of a bound entry, so override and reset see it too', () => {
  assert.deepEqual(routeMapOf({ value: { dsh: { model: 'zai/glm-5.4', effort: 'high' } }, layer: 'node' }), { dsh: 'zai/glm-5.4' })
  assert.deepEqual(routeMapOf({ value: 'zai/glm-5.4', layer: 'cycle' }, 'antigravity'), { antigravity: 'zai/glm-5.4' })
  assert.deepEqual(routeMapOf({ value: { dsh: {} }, layer: 'project' }), {})
})

test('a bound selection writes this host\'s entry alone, model and level one landed entry', () => {
  assert.equal(withSelectionOfHost('dsh', 'zai/glm-5.4', 'high'), '{"dsh":{"model":"zai/glm-5.4","effort":"high"}}')
  assert.equal(withSelectionOfHost('dsh', 'zai/glm-5.4'), '{"dsh":{"model":"zai/glm-5.4"}}', 'a blank level states no level')
  assert.equal(withRouteOfHost('dsh', 'zai/glm-5.4'), '{"dsh":"zai/glm-5.4"}', 'the bare route stays the model-at-default spelling')
})

/* ── The fold: split level ids of one base model ───────────────────────────────────────────── */

test('an id parses as a level variant only on a known effort suffix', () => {
  assert.deepEqual(effortVariantOf('hydrogen-high'), { base: 'hydrogen', effort: 'high' })
  assert.deepEqual(effortVariantOf('gemini-2.5-flash-xhigh'), { base: 'gemini-2.5-flash', effort: 'xhigh' })
  assert.equal(effortVariantOf('zai/glm-5.4'.split('/')[1]), null)
  assert.equal(effortVariantOf('deepseek-r1'), null, 'an unknown suffix is a product name, not a level')
  assert.equal(effortVariantOf('-high'), null)
  assert.deepEqual(MODEL_EFFORT_SUFFIXES, ['minimal', 'low', 'medium', 'high', 'xhigh'])
  assert.deepEqual(effortVariantOf('gemini-4-neon-minimal'), { base: 'gemini-4-neon', effort: 'minimal' })
  assert.equal(effortVariantOf('gemini-flash-worker-agy'), null)
  assert.equal(effortVariantOf('gemini-pro-orchestrator'), null)
  assert.equal(effortVariantOf('gemini-pro-orchestrator-neon'), null)
  assert.equal(effortVariantOf('gemini-3-flash'), null)
})

test('split level ids fold into one entry: the bare base rides along as the level-free default', () => {
  const groups = pickerGroupsOf([
    route('ni', 'hydrogen-high', 'Hydrogen High'),
    route('ni', 'hydrogen-low', 'Hydrogen Low'),
    route('ni', 'hydrogen', 'Hydrogen'),
    route('ni', 'solo', 'Solo'),
  ])
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0].models, [{
    value: 'ni/hydrogen',
    name: 'Hydrogen',
    defaultValue: 'ni/hydrogen',
    levels: [
      { effort: 'low', value: 'ni/hydrogen-low' },
      { effort: 'high', value: 'ni/hydrogen-high' },
    ],
  }, { value: 'ni/solo', name: 'Solo' }])
})

test('variants fold without a bare base too, and the name strips the level word; a lone variant stays plain', () => {
  const folded = pickerGroupsOf([
    route('ni', 'hydrogen-medium', 'Hydrogen Medium'),
    route('ni', 'hydrogen-high', 'Hydrogen High'),
  ])
  assert.deepEqual(folded[0].models, [{
    value: 'ni/hydrogen-medium',
    name: 'Hydrogen',
    levels: [
      { effort: 'medium', value: 'ni/hydrogen-medium' },
      { effort: 'high', value: 'ni/hydrogen-high' },
    ],
  }])
  /* One `foo-low` and no bare `foo` could be a product name: it stays a plain entry. */
  const plain = pickerGroupsOf([route('ni', 'foo-low', 'Foo Low')])
  assert.deepEqual(plain[0].models, [{ value: 'ni/foo-low', name: 'Foo Low' }])
  /* A bare base beside one variant folds: the pair is one model with two answers. */
  const paired = pickerGroupsOf([route('ni', 'foo-low', 'Foo Low'), route('ni', 'foo', 'Foo')])
  assert.equal(paired[0].models.length, 1)
  assert.equal(paired[0].models[0].defaultValue, 'ni/foo')
  assert.deepEqual(paired[0].models[0].levels, [{ effort: 'low', value: 'ni/foo-low' }])
  /* The fold never crosses providers: two providers naming the same base stay apart. */
  const apart = pickerGroupsOf([route('a', 'x-high'), route('b', 'x-low')])
  assert.equal(apart.length, 2)
  assert.ok(apart.every((group) => group.models.every((model) => model.levels === undefined)))
})

test('findPickerModel names the held entry: plain by value, folded by default or level', () => {
  const groups = pickerGroupsOf([
    route('zai', 'glm-5.4', 'GLM-5.4'),
    route('ni', 'hydrogen-high', 'Hydrogen High'),
    route('ni', 'hydrogen-low', 'Hydrogen Low'),
    route('ni', 'hydrogen', 'Hydrogen'),
  ])
  assert.deepEqual(findPickerModel(groups, 'zai/glm-5.4'), {
    model: { value: 'zai/glm-5.4', name: 'GLM-5.4' },
    level: null,
  })
  const held = findPickerModel(groups, 'ni/hydrogen-high')
  assert.equal(held?.model.name, 'Hydrogen')
  assert.deepEqual(held?.level, { effort: 'high', value: 'ni/hydrogen-high' })
  assert.equal(findPickerModel(groups, 'ni/hydrogen')?.level, null, 'the bare default carries no level')
  assert.equal(findPickerModel(groups, 'retired/missing'), null)
  assert.equal(findPickerModel(groups, ''), null)
})

/* ── The effort row's three states, and what each option lands ─────────────────────────────── */

test('no model in force: the row stands down as follow-default', () => {
  assert.deepEqual(effortReadingOf(null, null, 'dsh'), { kind: 'follow-default' })
})

test('a concrete model without levels stands down as unsupported — an out-of-catalogue route too', () => {
  assert.deepEqual(effortReadingOf({ model: 'zai/glm-5.4' }, { model: { value: 'zai/glm-5.4', name: 'GLM-5.4' }, level: null }, 'dsh'),
    { kind: 'unsupported' }, 'no registry levels, no list')
  assert.deepEqual(effortReadingOf({ model: 'zai/glm-5.4', effort: 'high' }, null, 'dsh'),
    { kind: 'unsupported' }, 'a dropped route is a concrete model whose levels nobody stated')
  assert.deepEqual(
    effortReadingOf(
      { model: 'zai/glm-5.4' },
      { model: { value: 'zai/glm-5.4', name: 'GLM-5.4', efforts: ['high'] }, level: null },
      'dsh',
    ),
    { kind: 'unsupported' },
    'one level is no choice',
  )
})

test('a plain model with levels opens: the default option leads, and each level lands the bound entry atomically', () => {
  const found = { model: { value: 'zai/glm-5.4', name: 'GLM-5.4', efforts: ['minimal', 'high'], defaultEffort: 'minimal' }, level: null }
  const reading = effortReadingOf({ model: 'zai/glm-5.4' }, found, 'dsh')
  assert.equal(reading.kind, 'open')
  assert.equal(reading.kind === 'open' && reading.defaultSaid, 'minimal', 'the row can say the default the registry states')
  assert.deepEqual(reading.kind === 'open' ? reading.options : [], [
    { kind: 'default', write: '{"dsh":"zai/glm-5.4"}' },
    { kind: 'level', effort: 'minimal', write: '{"dsh":{"model":"zai/glm-5.4","effort":"minimal"}}' },
    { kind: 'level', effort: 'high', write: '{"dsh":{"model":"zai/glm-5.4","effort":"high"}}' },
  ])
  assert.ok(reading.kind === 'open' && reading.current !== null && reading.current.kind === 'default',
    'no level bound: the model default wears the check')
  const explicit = effortReadingOf({ model: 'zai/glm-5.4', effort: 'high' }, found, 'dsh')
  assert.ok(explicit.kind === 'open' && explicit.current !== null && explicit.current.effort === 'high')
  const stray = effortReadingOf({ model: 'zai/glm-5.4', effort: 'turbo' }, found, 'dsh')
  assert.ok(stray.kind === 'open' && stray.current === null, 'a level nobody listed checks nothing')
})

test('a folded model opens on its variants: a pick lands the full id the host needs, never a separate effort', () => {
  const groups = pickerGroupsOf([route('ni', 'hydrogen-high'), route('ni', 'hydrogen-low'), route('ni', 'hydrogen')])
  const found = findPickerModel(groups, 'ni/hydrogen-high')
  const reading = effortReadingOf({ model: 'ni/hydrogen-high' }, found, 'ni')
  assert.equal(reading.kind, 'open')
  assert.deepEqual(reading.kind === 'open' ? reading.options : [], [
    { kind: 'default', write: '{"ni":"ni/hydrogen"}' },
    { kind: 'level', effort: 'low', write: '{"ni":"ni/hydrogen-low"}' },
    { kind: 'level', effort: 'high', write: '{"ni":"ni/hydrogen-high"}' },
  ])
  assert.ok(reading.kind === 'open' && reading.current !== null && reading.current.effort === 'high')
})

/* ── The search, and the words ─────────────────────────────────────────────────────────────── */

test('a model-list term keeps the rows its name, route value, or provider carries', () => {
  const rows = [
    { name: '跟随 DSH 默认模型', value: null, group: null },
    { name: 'GLM-5.4', value: 'zai/glm-5.4', group: 'Z.ai' },
    { name: 'Flash', value: 'google/flash', group: 'Google' },
  ]
  assert.deepEqual(routeMatches(rows, ''), [0, 1, 2], 'an empty term keeps everything, in order')
  assert.deepEqual(routeMatches(rows, 'glm'), [1], 'a model id matches')
  assert.deepEqual(routeMatches(rows, 'GOO'), [2], 'a provider group matches, case-insensitively')
  assert.deepEqual(routeMatches(rows, '默认'), [0], 'the follow choice matches by its own word')
  assert.deepEqual(routeMatches(rows, 'nothing'), [])
})

test('a level word says itself in the reader\'s language, and a word out of the records stands as spelled', () => {
  assert.equal(localizedEffortWord(t, 'high'), t('config.effort.word.high'))
  assert.equal(localizedEffortWord(t, 'XHigh'), t('config.effort.word.xhigh'), 'the fold\'s own suffixes are table words')
  assert.equal(localizedEffortWord(t, 'deluxe'), 'deluxe', 'an unknown level is the record\'s word in every language')
})

test('Antigravity parenthesized names fold cleanly, tiered pools stay distinct, and orchestrators stay plain', () => {
  const groups = pickerGroupsOf([
    route('agy', 'gemini-4-neon-high', 'Gemini Neon (High)'),
    route('agy', 'gemini-4-neon-low', 'Gemini Neon (Low)'),
    route('agy', 'claude-opus-5-5-low', 'Claude Opus 5.5 (Low)'),
    route('agy', 'claude-opus-5-5-xhigh', 'Claude Opus 5.5 (Extra High)'),
    route('agy', 'gemini-4-hydrogen-low', 'Gemini 4 Hydrogen (Low)'),
    route('agy', 'gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen (Medium)'),
    route('agy', 'gemini-4-hydrogen-high', 'Gemini 4 Hydrogen (High)'),
    route('agy', 'gemini-4-hydrogen-xhigh', 'Gemini 4 Hydrogen (XHigh)'),
    route('agy', 'gemini-4-hydrogen-tiered-high', 'Gemini 4 Hydrogen (High)'),
    route('agy', 'gemini-4-hydrogen-tiered-xhigh', 'Gemini 4 Hydrogen (XHigh)'),
    route('agy', 'gemini-flash-worker-agy', 'Gemini Helium (Orchestrator)'),
    route('agy', 'gemini-pro-orchestrator', 'Orchestrator (Carbon)'),
    route('agy', 'gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'),
    route('agy', 'gemini-3-flash', 'Gemini 3 Flash'),
  ])
  const models = groups[0].models
  assert.deepEqual(models.map((model) => model.name), [
    'Gemini Neon',
    'Claude Opus 5.5',
    'Gemini 4 Hydrogen',
    'Gemini 4 Hydrogen (Tiered)',
    'Gemini Helium (Orchestrator)',
    'Orchestrator (Carbon)',
    'Orchestrator (Neon)',
    'Gemini 3 Flash',
  ])
  assert.equal(defaultRouteOfFolded(models[0]), 'agy/gemini-4-neon-low', 'without bare default or medium, first variant wins')
  assert.equal(defaultRouteOfFolded(models[2]), 'agy/gemini-4-hydrogen-medium', 'without bare default, medium wins')
  assert.equal(defaultRouteOfFolded(models[3]), 'agy/gemini-4-hydrogen-tiered-high', 'tiered pool keeps its own high/xhigh variants')
  assert.equal(findPickerModel(groups, 'agy/gemini-4-hydrogen-tiered-xhigh')?.model.name, 'Gemini 4 Hydrogen (Tiered)')
  assert.equal(findPickerModel(groups, 'agy/gemini-4-hydrogen-xhigh')?.model.name, 'Gemini 4 Hydrogen')
  for (const plain of ['agy/gemini-flash-worker-agy', 'agy/gemini-pro-orchestrator', 'agy/gemini-pro-orchestrator-neon', 'agy/gemini-3-flash']) {
    const hit = findPickerModel(groups, plain)
    assert.equal(hit?.model.levels, undefined, `${plain} stays unfolded`)
    assert.deepEqual(effortReadingOf({ model: plain }, hit, 'antigravity'), { kind: 'unsupported' })
  }
  /* A plain unfolded route colliding with a folded `-tiered` pool still disambiguates the tiered label. */
  const plainCollision = pickerGroupsOf([
    route('agy', 'gemini-4-hydrogen', 'Gemini 4 Hydrogen'),
    route('agy', 'gemini-4-hydrogen-tiered-high', 'Gemini 4 Hydrogen (High)'),
    route('agy', 'gemini-4-hydrogen-tiered-xhigh', 'Gemini 4 Hydrogen (XHigh)'),
  ])[0].models
  assert.deepEqual(plainCollision.map((model) => model.name), [
    'Gemini 4 Hydrogen',
    'Gemini 4 Hydrogen (Tiered)',
  ])
})

test('defaultRouteOfFolded prefers bare defaultValue, then medium, then first level', () => {
  assert.equal(defaultRouteOfFolded({
    value: 'ni/hydrogen',
    name: 'Hydrogen',
    defaultValue: 'ni/hydrogen',
    levels: [
      { effort: 'medium', value: 'ni/hydrogen-medium' },
      { effort: 'high', value: 'ni/hydrogen-high' },
    ],
  }), 'ni/hydrogen')
  assert.equal(defaultRouteOfFolded({
    value: 'ni/hydrogen-low',
    name: 'Hydrogen',
    levels: [
      { effort: 'low', value: 'ni/hydrogen-low' },
      { effort: 'medium', value: 'ni/hydrogen-medium' },
      { effort: 'high', value: 'ni/hydrogen-high' },
    ],
  }), 'ni/hydrogen-medium')
  assert.equal(defaultRouteOfFolded({
    value: 'ni/hydrogen-low',
    name: 'Hydrogen',
    levels: [
      { effort: 'low', value: 'ni/hydrogen-low' },
      { effort: 'high', value: 'ni/hydrogen-high' },
    ],
  }), 'ni/hydrogen-low')
})

test('legacy bare-string model entries attribute their layer to localHost for reset and unset', () => {
  const legacyProject = { value: 'zai/glm-5.4', layer: 'project' }
  assert.deepEqual(sourcesOf(legacyProject, 'antigravity'), { antigravity: 'project' })
  assert.equal(sourceOfHost(legacyProject, 'antigravity', 'antigravity'), 'project')
  assert.equal(sourceOfHost(legacyProject, 'dsh', 'antigravity'), null)
  assert.equal(routeStatedOn(legacyProject, 'project', 'antigravity', undefined, 'antigravity'), true)
  assert.equal(routeStatedOn(legacyProject, 'project', 'dsh', undefined, 'antigravity'), false)
  assert.equal(routeStatedOn({ value: 'zai/glm-5.4', layer: 'cycle' }, 'line', 'dsh', undefined, 'dsh'), true)
  assert.equal(routeStatedOn({ value: 'zai/glm-5.4', layer: 'node' }, 'node', 'dsh', undefined, 'dsh'), true)
  assert.equal(routeStatedOn({ value: '-', layer: 'project' }, 'project', 'dsh', undefined, 'dsh'), false)
  assert.equal(routeStatedOn({ value: '', layer: 'project' }, 'project', 'dsh', undefined, 'dsh'), false)
  assert.equal(routeStatedOn({ value: 'zai/glm-5.4', layer: null }, 'project', 'dsh', undefined, 'dsh'), false)
})
