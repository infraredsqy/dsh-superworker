/* The two endpoints of the config section: locks in "what the engine's printed lines parse into",
 * "what a write lands on disk", and "where the reading's candidate words come from".
 *
 * Reading parses the lines the words layer prints; writing hands a `config set` line to that same
 * words layer — keys and values pass through unfiltered for it to judge (an unknown key or a value
 * outside the knob's kind is refused, nothing is written, and its own sentence rides back as
 * `detail`), and no path under `.superworker` is assembled locally. The candidates a dropdown row
 * offers are read off the engine's own declaration, not spelled here: the table this half hands is
 * the declaration read key by key.
 *
 *   node --test tests/
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acceptedLayers, BUILTIN_KNOBS, declaredKnobSpecs, knobSpecs, loadPlugins } from 'superworker-core'
import { SuperworkerRecordsGateway } from '../src/host/gateway.ts'
import { PANEL_PREF_DEFAULTS } from '../src/host/settings-fields.ts'
import { disabledPluginsOf } from '../src/host/seams.ts'
import { shippedPluginsDir } from '../src/host/skill-paths.ts'
import { declaredKnobs, knobOwnersOf, parseConfigList, withDeclaredKnobs } from '../src/host/project-config.ts'
import { backfillProjectPresetLines, starterPresetNamed } from '../src/host/write.ts'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { project as throwaway } from './helpers/superworker-project.mjs'

/* One machine layer for this file: the global settings layer lives in the home directory, and
 * `SUPERWORKER_HOME_DIR` is the engine's own switch for it — a test may not read the developer's own home. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-host-config-home-')
after(pinned.restore)

/** The four lines printed by a local `config list`, verbatim. */
const LISTED = [
  'max_agents    = 1（项目 .superworker/config.json）',
  'test_tier     = full（项目 .superworker/config.json）',
  'worktree_mode = off（项目 .superworker/config.json）',
  'issue_repair  = on（出厂默认）',
].join('\n')

/** A throwaway project: `.superworker` laid down by the engine itself, closed again when the case is done. */
const project = () => throwaway('superworker-host-config-')

test('The four lines printed by the tool: value and the layer it lives in both read out', () => {
  const entries = parseConfigList(LISTED)

  /* The keys are whatever the tool printed: no list is maintained here — what's printed is what's parsed. */
  assert.deepEqual(Object.keys(entries).sort(), ['issue_repair', 'max_agents', 'test_tier', 'worktree_mode'])
  assert.deepEqual(entries['max_agents'], { value: '1', layer: 'project' })
  assert.deepEqual(entries['test_tier'], { value: 'full', layer: 'project' })
  assert.deepEqual(entries['worktree_mode'], { value: 'off', layer: 'project' })
  assert.deepEqual(entries['issue_repair'], { value: 'on', layer: 'default' })
})

test('The global layer: the tool prints the home copy, read as global', () => {
  const entries = parseConfigList('issue_repair  = off（全局 ~/.superworker/config.json）')

  assert.deepEqual(entries['issue_repair'], { value: 'off', layer: 'global' })
})

/*
 * The tool has printed its layer tag two ways: the Chinese words inside full-width parentheses, and
 * the English words inside half-width ones. Both are inbound tokens matched against the tool's
 * stdout — never rendered — so this reader accepts either rather than pinning the one the tool
 * happened to print when it was written. Getting this wrong is silent: the parse yields no entries,
 * the panel draws no settings rows, and nothing errors.
 */
test('Both layer-tag spellings read: Chinese names in full-width parentheses, English in half-width', () => {
  const chinese = parseConfigList([
    'max_agents    = 1（项目 .superworker/config.json）',
    'issue_repair  = on（出厂默认）',
    'worktree_mode = off（全局 ~/.superworker/config.json）',
  ].join('\n'))
  const english = parseConfigList([
    'max_agents    = 1 (project .superworker/config.json)',
    'issue_repair  = on (factory default)',
    'worktree_mode = off (global ~/.superworker/config.json)',
  ].join('\n'))

  assert.deepEqual(chinese, english, 'both spellings must read into the same table')
  assert.deepEqual(english['max_agents'], { value: '1', layer: 'project' })
  assert.deepEqual(english['issue_repair'], { value: 'on', layer: 'default' })
  assert.deepEqual(english['worktree_mode'], { value: 'off', layer: 'global' })
})

test('Under half-width parentheses an unknown layer name still reads empty — width changes no verdict', () => {
  const entries = parseConfigList('test_tier     = minimal (nobody knows this layer)')

  assert.deepEqual(entries['test_tier'], { value: 'minimal', layer: null })
})

test('An unknown layer name: the line stays, the layer tag stays empty — no layer invented for the tool', () => {
  const entries = parseConfigList('test_tier     = minimal（这一层谁都不认得）')

  assert.deepEqual(entries['test_tier'], { value: 'minimal', layer: null })
})

test('Anything but a setting line is dropped: the extra warning, blank lines, the value-less line', () => {
  const entries = parseConfigList([
    "Warning: C:\\ws\\.superworker\\config.json 里的 'spawner' 不是可配的键，已跳过（可配的：issue_repair, max_agents）",
    '',
    'max_agents    = 2（项目 .superworker/config.json）',
    'test_tier     = （项目 .superworker/config.json）',
  ].join('\n'))

  assert.deepEqual(Object.keys(entries), ['max_agents'])
})

test('The cells this half hands are the engine\'s own declaration, read key by key — not a second list', async () => {
  const knobs = await declaredKnobs()
  assert.ok(Object.keys(knobs).length > 0, 'the engine declares at least one knob; an empty table would hand the panel nothing')
  for (const [key, spec] of Object.entries(knobSpecs())) {
    const declared = spec.values === undefined || spec.values.length === 0 ? undefined : [...spec.values]
    assert.deepEqual(knobs[key]?.options, declared, `${key}: the candidates are the declaration's, whatever the declaration says`)
    assert.deepEqual(knobs[key]?.layers, [...acceptedLayers(spec)], `${key}: the layers are the declaration's own`)
  }
})

test('A plugin-declared word knob\'s vocabulary rides the same read: the pipeline plugin\'s answer declares exactly technical / plain', async () => {
  const knobs = await declaredKnobs()

  /* The plugin half reaches this table only through the engine's own declaration read
   * (`declaredKnobSpecs` folded into `knobSpecs`): the values are the shipped declaration's, in its
   * order — a second spelling here would drift from the plugin the engine answers from. */
  assert.deepEqual(knobs['answer']?.options, ['technical', 'plain'], 'the plugin\'s word knob is read off the shipped declaration, not dropped')
})

test('The four inspections state a factory number in their own declaration, and no recommended copy beside it', async () => {
  /* The number a line is judged against has one home: the declaration's `default`, the last layer of
   * the chain every workspace and every pipeline reads. The settings page writes the project and the
   * line layers only, so a declaration that stated no number would leave every fresh project on a
   * warning triangle. Read through the engine's own merge, over the folders this package ships. */
  const scan = await loadPlugins(shippedPluginsDir())
  const specs = knobSpecs(declaredKnobSpecs(scan.folders))
  const factory = {
    split_line_threshold: 1500,
    max_review_rounds: 1,
    issue_pool_weight_limit: 40,
    test_seconds_limit: 60,
  }
  for (const [key, value] of Object.entries(factory)) {
    assert.equal(specs[key]?.default, value, `${key}: the declaration carries its factory number`)
    assert.equal(specs[key]?.recommended, undefined, `${key}: one number, one home — no recommended copy beside the factory number`)
  }

  /* The rest of the four inspections' shape is the same shape: each names a switch and its line, each
   * hangs under the code suite (`requires`), and the switch stays on so installing the plugin is the
   * consent. */
  const subscribed = ['issue_pool', 'issue_pool_weight_limit', 'test_audit', 'test_seconds_limit', 'file_split', 'split_line_threshold']
  for (const key of subscribed) {
    assert.ok(key in specs, `${key}: declared by a shipped inspection`)
  }
  const knobs = await declaredKnobs()
  const ownerOf = { issue_pool_weight_limit: 'issue', test_seconds_limit: 'test-audit', split_line_threshold: 'file-split' }
  for (const [key, plugin] of Object.entries(ownerOf)) {
    assert.deepEqual(knobs[key]?.requires, ['code'], `${key}: the inspection hangs under the code suite, as its declaration names it`)
    assert.equal(knobs[key]?.plugin, plugin, `${key}: the inspection's knob names the plugin that declares it`)
  }
  for (const key of ['code', 'test_tier', 'doc_sync']) {
    assert.equal(knobs[key]?.plugin, 'code', `${key}: the suite's own knob names the suite that declares it`)
    assert.equal(knobs[key]?.requires, undefined, `${key}: the suite names no parent of its own`)
  }
  for (const key of Object.keys(BUILTIN_KNOBS)) {
    assert.equal(knobs[key]?.recommended, undefined, `${key}: a built-in setting states no recommendation`)
    assert.equal(knobs[key]?.plugin, undefined, `${key}: a built-in setting subscribes to no plugin`)
    assert.equal(knobs[key]?.requires, undefined, `${key}: a built-in setting names no parent plugin`)
  }
})

test('Installing an inspection enables it everywhere: its knobs arrive already switched on and already numbered', async () => {
  /* The panel's disabled list is machine-wide, and the settings page is its one writer. Reading the
   * table with that list is what the project page does: a disabled plugin contributes no knobs at all,
   * so its rows do not exist. Taking one name off the list is the whole install, and the declaration's
   * own cells are what the reader then sees in force — no workspace, no second switch. */
  const shipped = PANEL_PREF_DEFAULTS.disabledPlugins
  const off = await declaredKnobs([...shipped])
  for (const key of ['review_auto', 'max_review_rounds', 'file_split', 'split_line_threshold']) {
    assert.equal(off[key], undefined, `${key}: an uninstalled inspection contributes no row`)
  }

  const installed = await declaredKnobs(shipped.filter((id) => id !== 'review'))
  for (const key of ['review_auto', 'max_review_rounds']) {
    assert.ok(key in installed, `${key}: installing the plugin is the one act that makes the row appear`)
  }
  assert.equal(installed['review_auto'] !== undefined, true)
  const scan = await loadPlugins(shippedPluginsDir())
  const specs = knobSpecs(declaredKnobSpecs(scan.folders))
  assert.equal(specs['review_auto']?.default, 'on', 'the switch is already on: the drawer toggle is not a second switch to flip')
  assert.equal(specs['max_review_rounds']?.default, 1, 'the line is already numbered: the review round happens at once')
})

test('The host reads the same factory list the panel does: no recorded list means the factory one, an empty one means everything installed', () => {
  /* The panel's factory and the host's answer have to be one answer, or a machine with the settings
   * document still unread would install the three inspections on the way in. */
  assert.deepEqual([...disabledPluginsOf(null)], [...PANEL_PREF_DEFAULTS.disabledPlugins])
  assert.deepEqual([...disabledPluginsOf({})], [...PANEL_PREF_DEFAULTS.disabledPlugins])
  /* A recorded empty list is the reader's own answer: everything installed. */
  assert.deepEqual([...disabledPluginsOf({ disabledPlugins: [] })], [])
  /* Unwrapped from the volatile reference the host hands around, and kept in the panel's own order. */
  assert.deepEqual(
    [...disabledPluginsOf({ disabledPlugins: { get: () => ['test-audit', 'nope', 'review', 42] } })],
    ['review', 'test-audit'],
  )
})

test('Two plugins sharing a name: the dependency follows the folder the merge folds, so a broken first cell claims nothing', async () => {
  /* A folder whose cell the engine's gate turns away (an integer stating a word) names the key but cannot
   * hold it; the next folder that can take the cell keeps the name. This is the same first-claim rule the
   * merged table folds by — read here through the host's own ownership table, on folders laid out by hand
   * so the case does not depend on any shipped declaration drifting into a collision. */
  const folders = [
    {
      name: 'aaa-broken', folder: '/plugins/aaa-broken', problems: [],
      decl: { requires: ['code'], knobs: { shared_knob: { kind: 'integer', default: 'not-a-number', summary: 's' } } },
    },
    {
      name: 'zzz-sound', folder: '/plugins/zzz-sound', problems: [],
      decl: { requires: ['art'], knobs: { shared_knob: { kind: 'integer', default: 7, summary: 's' } } },
    },
  ]
  const owners = knobOwnersOf(folders)
  assert.equal(owners.size, 1, 'only the key the merge really folds is owned')
  assert.equal(owners.get('shared_knob')?.plugin, 'zzz-sound', 'the cell the gate turns away claims no name: the sound folder owns it')
  assert.deepEqual(owners.get('shared_knob')?.requires, ['art'], 'the parents are the owning folder\'s, not the first folder that named the key')

  /* The spec and the ownership are one read: the merged cell is that same folder's. */
  assert.equal(knobSpecs(declaredKnobSpecs(folders))['shared_knob']?.default, 7, 'the spec comes from the folder the ownership names')
})

test('A plugin naming a built-in setting owns no knob: the plugin\'s declaration never lands on the engine\'s own cell', async () => {
  const folders = [{
    name: 'shadowing', folder: '/plugins/shadowing', problems: [],
    decl: { requires: ['code'], knobs: { max_agents: { kind: 'integer', default: 9, recommended: 9, summary: 's' } } },
  }]

  assert.equal(knobOwnersOf(folders).has('max_agents'), false, 'a name the engine\'s own list holds belongs to no plugin')
  /* And the merge keeps the built-in cell, so there is no plugin declaration for those cells to describe either. */
  assert.equal(knobSpecs(declaredKnobSpecs(folders))['max_agents']?.default, 3, 'the built-in cell stays in force')
})

test('The recommended, plugin and requires cells lay onto printed entries only, like options and layers', async () => {
  /* The lay-on is what this case holds: a cell the table carries rides the entry the reading printed.
   * The four shipped inspections state factory numbers now, so none of them states a recommendation —
   * a hand-made table stands in for the third-party plugin that does. */
  const knobs = await declaredKnobs()
  const table = {
    ...knobs,
    issue_pool_weight_limit: { ...knobs['issue_pool_weight_limit'], recommended: 40 },
  }
  const entries = withDeclaredKnobs(
    parseConfigList('issue_pool_weight_limit = 40（项目 .superworker/config.json）'),
    table,
  )
  const declared = table['issue_pool_weight_limit']
  assert.deepEqual(entries['issue_pool_weight_limit'], {
    value: '40', layer: 'project',
    layers: declared.layers, recommended: 40, plugin: declared.plugin, requires: declared.requires,
  }, 'the plugin\'s own cells ride the entry the reading holds')

  /* Cells ride on readings and never stand alone: a key the tool did not print gets no entry. */
  assert.deepEqual(withDeclaredKnobs({}, knobs), {})
})

test('Cells are laid onto the parsed entries: only keys the declaration knows, nothing fabricated for the rest', async () => {
  const knobs = await declaredKnobs()
  const entries = withDeclaredKnobs(parseConfigList(LISTED), knobs)
  assert.deepEqual(entries['worktree_mode'], {
    value: 'off', layer: 'project', options: knobs['worktree_mode'].options, layers: knobs['worktree_mode'].layers,
  })
  assert.deepEqual(entries['test_tier'], {
    value: 'full', layer: 'project', options: knobs['test_tier'].options, layers: knobs['test_tier'].layers,
    plugin: knobs['test_tier'].plugin,
  }, 'a plugin-declared key carries the plugin cell beside its vocabulary; a built-in one carries none')
  assert.deepEqual(entries['max_agents'], {
    value: '1', layer: 'project', layers: knobs['max_agents'].layers,
  }, 'a key with no declared vocabulary carries no candidates, and its layers still ride')
  assert.deepEqual(entries['issue_repair'], { value: 'on', layer: 'default' }, 'a key the tool printed but the declaration does not know is untouched')
  /* A key the declaration knows but the tool never printed gets no entry: cells ride on readings, never stand alone. */
  assert.deepEqual(withDeclaredKnobs({}, knobs), {})
})

test('A read answers `config list` at this workspace root; the table is the lines it printed', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readConfig('s1', '')

    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.equal(reading.workspaceRoot, stage.root, 'reads this session\'s own root')
    assert.equal(reading.refusal, null, 'the success branch carries no refusal')
    assert.deepEqual(
      reading.entries['worktree_mode'],
      {
        value: 'off', layer: 'default', options: (await declaredKnobs())['worktree_mode'].options, layers: (await declaredKnobs())['worktree_mode'].layers,
      },
      'unset means the factory default, and the declaration\'s cells ride along',
    )
    assert.equal(reading.entries['max_agents']?.layer, 'default')
    assert.equal(reading.entries['max_agents']?.options, undefined, 'a key with no declared vocabulary carries no candidates')
  } finally {
    stage.done()
  }
})

test('A failed read: it says so plainly, invents no line, and the reason is still the engine\'s own', async () => {
  const stage = await project()
  try {
    /* A project settings file that is not JSON: the engine refuses, and its sentence is the detail. */
    writeFileSync(join(stage.root, '.superworker', 'config.json'), '{ this is not json')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readConfig('s1', '')

    /* The reason is a code, and the engine's own words ride along as the detail: those words are not
     * this plugin's to translate, and the panel prints them as they came. */
    assert.equal(reading.ok, false)
    assert.equal(reading.text, '', 'on failure nothing goes into text — that sentence has no language')
    assert.equal(reading.refusal?.code, 'tool-refused')
    assert.ok((reading.refusal?.detail ?? '').length > 0, 'the engine said why; the reason is in detail')
    assert.deepEqual(reading.entries, {})
  } finally {
    stage.done()
  }
})

/** A line laid down in state.json, the target of the line door's reads and writes. */
function seedLine(root, cycleId) {
  writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({
    cycles: [{
      id: cycleId, title: `cycle ${cycleId}`, holding: [], path: [],
      created_at: '2020-01-01T00:00:00Z', updated_at: '2020-01-01T00:00:00Z',
    }],
  }, null, 2), 'utf8')
}

test('The line door reads what one line sees, and the write lands in that line\'s own slot', async () => {
  const stage = await project()
  try {
    seedLine(stage.root, 'c1')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)

    const write = await gateway.setLineConfig('s1', '', 'c1', 'parallel', '2')
    assert.equal(write.ok, true, write.detail)
    const reading = await gateway.readLineConfig('s1', '', 'c1')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.deepEqual(reading.entries['parallel'], {
      value: '2', layer: 'cycle', layers: (await declaredKnobs())['parallel'].layers,
    }, 'the line layer speaks, and the knob\'s own cells ride')

    // The record slot is the landing spot: the same one the planner folds.
    const state = JSON.parse(readFileSync(join(stage.root, '.superworker', 'state.json'), 'utf8'))
    assert.deepEqual(state.cycles[0].policies, { parallel: 2 })

    const clear = await gateway.unsetLineConfig('s1', '', 'c1', 'parallel')
    assert.equal(clear.ok, true, clear.detail)
    const cleared = JSON.parse(readFileSync(join(stage.root, '.superworker', 'state.json'), 'utf8'))
    assert.deepEqual(cleared.cycles[0].policies, {})
  } finally {
    stage.done()
  }
})

test('The project door takes one entry off, so the wider layer answers again', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const write = await gateway.setConfig('s1', '', 'worktree_mode', 'reuse')
    assert.equal(write.ok, true, write.detail)
    assert.equal((await gateway.readConfig('s1', '')).entries['worktree_mode']?.layer, 'project')

    /* The one road off this layer: a knob whose absence is a reading (the route) has no other way back
     * to what the layer below says, and a knob with a factory value proves it lands where it should. */
    const clear = await gateway.unsetConfig('s1', '', 'worktree_mode')
    assert.equal(clear.ok, true, clear.detail)
    const after = await gateway.readConfig('s1', '')
    assert.equal(after.entries['worktree_mode']?.layer, 'default', 'the factory cell shows through again')
    const file = JSON.parse(readFileSync(join(stage.root, '.superworker', 'config.json'), 'utf8'))
    assert.equal('worktree_mode' in file, false, 'the entry is gone from the project file, not set to a word')
  } finally {
    stage.done()
  }
})

test('The route row arrives with the reading: this host\'s own routes, grouped by the provider that runs them', async () => {
  const stage = await project()
  try {
    /* The registry is a host service, read structurally: the two list verbs are all this half asks of
     * it. One provider refuses its list, and its silence takes no other provider's routes with it. */
    const llm = {
      listProviders: () => [{ id: 'zai', name: 'Z.ai' }, { id: 'google', name: 'Google' }, { id: 'dead', name: 'Down' }],
      listModels: async (provider) => {
        if (provider === 'dead') throw new Error('no credential')
        return provider === 'zai'
          ? [{ id: 'glm-5.4', name: 'GLM-5.4' }]
          : [{ id: 'flash', name: 'Flash-Lite' }, { id: 'pro', name: 'Pro' }]
      },
    }
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root, services: { llm } }).ctx)
    const reading = await gateway.readConfig('s1', '')
    assert.deepEqual(reading.routes, [
      { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
      { provider: 'google', model: 'flash', name: 'Flash-Lite', providerName: 'Google' },
      { provider: 'google', model: 'pro', name: 'Pro', providerName: 'Google' },
    ], 'the ids are the value, the names are the label, and one dead provider costs nobody else a route')

    /* A host with no registry answers no routes at all: the row still stands on the route in force and
     * still takes a typed one, so nothing becomes unreachable. */
    const bare = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    assert.deepEqual((await bare.readConfig('s1', '')).routes, [])
  } finally {
    stage.done()
  }
})

test('A line the record does not have is the engine\'s refusal, on the same reading shape', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readLineConfig('s1', '', 'nope')
    assert.equal(reading.ok, false)
    assert.ok((reading.refusal?.detail ?? '').length > 0, 'the engine said why')
    assert.deepEqual(reading.entries, {})
  } finally {
    stage.done()
  }
})

test('The global door reads the machine layer alone, and the write lands in the home copy', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readGlobalConfig('s1', '')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    // A knob only the line layer takes is not in a machine-layer reading; the width knob takes the
    // wide layers too, so it reads here at its factory value.
    assert.equal(reading.entries['when_shelved'], undefined)
    assert.equal(reading.entries['parallel']?.layer, 'default')
    assert.equal(reading.entries['answer']?.layer, 'default')

    const write = await gateway.setGlobalConfig('s1', '', 'answer', 'technical')
    assert.equal(write.ok, true, write.detail)
    const knobs = await declaredKnobs()
    const after = await gateway.readGlobalConfig('s1', '')
    assert.deepEqual(after.entries['answer'], {
      value: 'technical', layer: 'global', options: knobs['answer'].options, layers: knobs['answer'].layers,
      plugin: knobs['answer'].plugin,
    })
    // The project file the workspace keeps stays out of it: the machine layer is the layer this door reads.
    assert.equal((await gateway.readConfig('s1', '')).entries['answer']?.layer, 'global', 'the machine value shows through the wide reading too')
  } finally {
    stage.done()
  }
})

test('The global door works without a session or a .superworker project directory', async () => {
  const emptyDir = mkdtempSync(join(tmpdir(), 'superworker-non-project-'))
  try {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: emptyDir }).ctx)
    const reading = await gateway.readGlobalConfig('', '')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.ok(reading.entries['answer'] !== undefined, 'answer knob is present without a project record')

    const write = await gateway.setGlobalConfig('', '', 'answer', 'plain')
    assert.equal(write.ok, true, write.detail)
    const after = await gateway.readGlobalConfig('', '')
    assert.equal(after.ok, true, after.refusal?.detail)
    assert.equal(after.entries['answer']?.value, 'plain')
    assert.equal(after.entries['answer']?.layer, 'global')
  } finally {
    rmSync(emptyDir, { recursive: true, force: true })
  }
})

/* ---- the starter preset: the facts the project door carries, and the two writes ---- */

test('The project door carries the starter-preset facts, and a preset-born project matches the factory preset', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readConfig('s1', '')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.equal(reading.preset?.globalPreset, 'code', 'with no machine layer the factory starter is in force')
    assert.equal(reading.preset?.projectPreset, 'code', 'init landed the preset fields, and the project states that preset whole')
    assert.equal(reading.preset?.differsFromGlobal, false, 'no difference is the ordinary reading')
    assert.equal(reading.preset?.missingCode, false, 'the explicit code setting is there')
  } finally {
    stage.done()
  }
})

test('The facts answer the machine layer: switching the starter preset turns the standing into a difference, and the project keeps its birth preset', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const write = await gateway.setGlobalConfig('s1', '', 'starter_preset', 'general')
    assert.equal(write.ok, true, write.detail)

    const reading = await gateway.readConfig('s1', '')
    assert.equal(reading.preset?.globalPreset, 'general', 'the machine layer now names general')
    assert.equal(reading.preset?.projectPreset, 'code', 'the project keeps the preset it was born with — a global change never reaches back')
    assert.equal(reading.preset?.differsFromGlobal, true, 'the difference is the fact the session notice and the panel banner are spelled from')
    assert.equal(reading.preset?.missingCode, false, 'a difference is not a missing code setting: the two facts stand apart')
  } finally {
    stage.done()
  }
})

test('A project config without an explicit code setting reads as the legacy shape: missing, and stating no whole preset', async () => {
  const stage = await project()
  try {
    writeFileSync(join(stage.root, '.superworker', 'config.json'), '{"review_auto":"on"}', 'utf8')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readConfig('s1', '')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.equal(reading.preset?.missingCode, true, 'no explicit code word is the legacy shape')
    assert.equal(reading.preset?.projectPreset, null, 'a partial config states no whole preset')
    assert.equal(reading.preset?.differsFromGlobal, true, 'a field the project does not state differs from the preset in force')
  } finally {
    stage.done()
  }
})

test('The line door and the machine door carry no preset facts: neither names a project', async () => {
  const stage = await project()
  try {
    writeFileSync(join(stage.root, '.superworker', 'state.json'), JSON.stringify({
      cycles: [{ id: 'c1', title: 'one line', holding: [], path: [], created_at: '2020-01-01T00:00:00Z', updated_at: '2020-01-01T00:00:00Z' }],
    }), 'utf8')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    assert.equal('preset' in (await gateway.readLineConfig('s1', '', 'c1')), false, 'the line door names a line, not a project standing')
    assert.equal('preset' in (await gateway.readGlobalConfig('s1', '')), false, 'the machine door names no project at all')
  } finally {
    stage.done()
  }
})

test('The starter-preset write lands on the machine layer, and a word outside the two presets writes nothing', async () => {
  const stage = await project()
  try {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    /* The machine layer's starter cell as this case finds it (an earlier case may have written it):
     * the refused word is judged against this snapshot, not against any assumed factory state. */
    const before = (await gateway.readGlobalConfig('s1', '')).entries['starter_preset']

    /* The closed two-word vocabulary is the engine's own: the words layer judges the value, so a
     * foreign word answers as its refusal and nothing lands. */
    const refused = await gateway.setGlobalConfig('s1', '', 'starter_preset', 'studio')
    assert.equal(refused.ok, false, 'the words layer refuses a word outside the two presets')
    assert.deepEqual((await gateway.readGlobalConfig('s1', '')).entries['starter_preset'], before, 'the refused word changed nothing on the machine layer')

    const write = await gateway.setGlobalConfig('s1', '', 'starter_preset', 'general')
    assert.equal(write.ok, true, write.detail)
    const knobs = await declaredKnobs()
    assert.deepEqual((await gateway.readGlobalConfig('s1', '')).entries['starter_preset'], {
      value: 'general', layer: 'global', options: knobs['starter_preset'].options, layers: knobs['starter_preset'].layers,
    }, 'the machine layer carries the word')
    /* And the project file is not the landing spot: this knob takes the machine layer alone. */
    const file = JSON.parse(readFileSync(join(stage.root, '.superworker', 'config.json'), 'utf8'))
    assert.equal('starter_preset' in file, false, 'the project config states no starter preset')
  } finally {
    stage.done()
  }
})

test('The one-click backfill lands the preset\'s fields on the project layer, keeps what it does not own, and refuses a foreign name whole', async () => {
  const stage = await project()
  try {
    /* The machine layer is put back on the factory starter first, so this case's difference reading
     * is its own and not the previous case's leftover flip. */
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    assert.equal((await gateway.setGlobalConfig('s1', '', 'starter_preset', 'code')).ok, true)

    writeFileSync(join(stage.root, '.superworker', 'config.json'), '{"note":"keep"}', 'utf8')
    const refused = await gateway.backfillProjectPreset('s1', '', 'studio')
    assert.equal(refused.ok, false, 'the name is judged before the first field is written')
    assert.deepEqual(JSON.parse(readFileSync(join(stage.root, '.superworker', 'config.json'), 'utf8')), { note: 'keep' }, 'nothing landed')

    const write = await gateway.backfillProjectPreset('s1', '', 'general')
    assert.equal(write.ok, true, write.detail)
    assert.deepEqual(JSON.parse(readFileSync(join(stage.root, '.superworker', 'config.json'), 'utf8')), {
      note: 'keep', code: 'off', node_review_rounds: 0, review_auto: 'off', worktree_mode: 'off',
    }, 'the preset\'s fields are the project layer\'s own settings now, and the cell they do not own stays')

    const reading = await gateway.readConfig('s1', '')
    assert.equal(reading.preset?.missingCode, false, 'the explicit code setting is in')
    assert.equal(reading.preset?.projectPreset, 'general', 'the project states the backfilled preset whole')
    assert.equal(reading.preset?.differsFromGlobal, true, 'the backfilled project keeps its own choice — it does not chase the machine layer')
  } finally {
    stage.done()
  }
})

test('The write lines are composed off the engine\'s own preset table, not respelled here', () => {
  assert.deepEqual(
    backfillProjectPresetLines('general').map((line) => line.join(' ')),
    ['config set code off', 'config set node_review_rounds 0', 'config set review_auto off', 'config set worktree_mode off'],
    'the fields are the starter preset\'s own, in the engine table\'s order',
  )
  assert.equal(starterPresetNamed('code'), true)
  assert.equal(starterPresetNamed('general'), true)
  assert.equal(starterPresetNamed('studio'), false, 'a word outside the engine\'s two names is not a preset')
  assert.equal(starterPresetNamed(42), false)
})